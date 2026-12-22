require('dotenv').config();

const fs = require('fs');
const path = require('path');

//npm packages for XML parsing and MS-SQL
const { XMLParser } = require('fast-xml-parser');
const sql = require('mssql');

//Folder paths
const INBOX_DIR = path.join(__dirname, 'inbox');
const PROCESSED_DIR = path.join(__dirname, 'processed');
const QUARANTINE_DIR = path.join(__dirname, 'quarantine');

//Lookup table for hospital codes
const HOSPITAL_MAP = {
    QEHB: 'Queen Elizabeth Hospital Birmingham',
    BHH: 'Birmingham Heratlands Hospital',
    GHH: 'Good Hope Hospital',
    SOL: 'Solihull Hospital'
};

//SQL Server connnection config
const dbConfig = {
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    server: process.env.DB_SERVER,
    port: parseInt(process.env.DB_PORT, 10),
    database: process.env.DB_NAME,
    options: {
        encrypt: false,
        trustServerCertificate: true
    }
};

function isValidNHSNumber(nhsNumber) {
    const clean = String(nhsNumber || '').replace(/\+/g, '');

    //Check if 10 digits
    if (!/^\d{10}$/.test(clean)) return false;

    let total = 0;
    for (let i=0; i<9; i++){
        const digit = parseInt(clean[i], 10);
        const weight = 10 - i;
        total += digit * weight;
    }

    const remainder = total % 11;
    let checkDigit = 11 - remainder;
    if (checkDigit === 11) checkDigit = 0;
    if (checkDigit === 10) return false; //10 is not valid check digit

    const tenthDigit = parseInt(clean[9], 10);
    return checkDigit === tenthDigit;
}

//To log error and move things to qurantine folder
async function quarantineFile(pool, fileName, messageId, reason, rawXml){
    console.error(`[QUARANTINED] ${fileName} -> ${reason}`);

    await pool.request()
        .input('MessageId', sql.VarChar(50), messageId || null)
        .input('FileName', sql.VarChar(255), fileName)
        .input('ErrorReason', sql.VarChar(500), reason)
        .input('RawPayload', sql.NVarChar(sql.MAX), rawXml)
        .query(`
            INSERT INTO ErrorLog (MessageId, FileName, ErrorReason, RawPayload)
            VALUES (@MessageId, @FileName, @ErrorReason, @RawPayload)
        `);
    
    fs.renameSync(path.join(INBOX_DIR, fileName), path.join(QUARANTINE_DIR, fileName));
}


//Integration Loop
async function runPipeline() {
    let pool;
    try {
        //connect to server
        pool = await sql.connect(dbConfig);
        console.log('Connected to SQL Server(Clinical_Integration_DB');

        const files = fs.readdirSync(INBOX_DIR).filter(f => f.endsWith('.xml'));

        if (files.length === 0){
            console.log ('Inbox is empty. Nothing to process.');
            return;
        }

        //Congifuring XML parser (step 1)
        const parser = new XMLParser({parseTagValue: false});

        for (const fileName of files) {
            const filePath = path.join(INBOX_DIR, fileName);
            const rawXml = fs.readFileSync(filePath, 'utf-8');

            //Parse XML
            let parsed;
            try{
                parsed = parser.parse(rawXml);
            } catch (xmlErr){
                await quarantineFile(pool, fileName, null, 'Malformed XML syntax', rawXml);
                continue;
            }

            const msg = parsed?.LabMessage;
            const messageId = msg?.Header?.MessageId?.trim();
            const siteCode = msg?.Header?.SendingSiteCode?.trim();
            const nhsNumber = msg?.Patient?.NHSNumber?.trim();
            const patientName = msg?.Patient?.Name?.trim();
            const testName = msg?.Observation?.TestName?.trim();
            const rawTestValue = msg?.Observation?.TestValue?.trim();
            const unit = msg?.Observation?.Unit?.trim();

            //Validate required fields (step 2)
            if (!messageId || !siteCode || !nhsNumber || !patientName || !testName || !rawTestValue || !unit ){
                await quarantineFile(pool, fileName, messageId, 'Missing one or more mandatory XML fields', rawXml);
                continue;
            }

            // Validate and map hospital site code (step 3)
            const hospitalName = HOSPITAL_MAP[siteCode];
            if (!hospitalName){
                await quarantineFile(pool, fileName, messageId, `Unknown SendingSiteCode:${siteCode}`, rawXml);
                continue;
            }

            //Validate NHS Number (modulus 11) (step 4)
            if (isValidNHSNumber(nhsNumber)){
                await quarantineFile(pool, fileName, messageId, `Invalid NHS Number (failed modulus 11): ${nhsNumber}`);
                continue;
            }

            //validate numeric TestValue
            const numericValue = parseFloat(rawTestValue);
            if (isNaN(numericValue)) {
                await quarantineFile(pool, fileName, messageId, `Non-numeric TestValue received: "${rawTestValue}"`, rawXml);
                continue;
            }

            // Execute TSQL Procedure 
            const result = await pool.request()
                .input('MessageId', sql.VarChar(50), messageId)
                .input('SendingSiteCode', sql.VarChar(10), siteCode)
                .input('SendingSiteName', sql.VarChar(100), hospitalName)
                .input('NHSNumber', sql.Char(10), nhsNumber)
                .input('PatientName', sql.VarChar(100), patientName)
                .input('TestName', sql.VarChar(100), testName)
                .input('TestValue', sql.Decimal(10, 2), numericValue)
                .input('Unit', sql.VarChar(20), unit)
                .output('StatusMessage', sql.VarChar(100))
                .execute('usp_SaveLabResult');
            
            const status = result.output.StatusMessage;

            if (status === 'DUPLICATE_SKIPPED') {
                console.log(`Duplicate ${fileName} already exists in DB. Moving to Processed.`);
            } else { 
                console.log(`Success! ${fileName} -> Saved ${testName} (${numericValue} ${unit}) from ${hospitalName}`);
            }

            //Move successfully handled file to Processed folder
            fs.renameSync(filePath, path.join(PROCESSED_DIR, fileName));
        } 
    
    } catch (err) {
        console.error('Pipeline System Error:', err.message);    
    }finally{
        if (pool) await pool.close();
    }
}

runPipeline();
