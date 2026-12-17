-- Creating a database for Clinical XML Integration Pipeline demo
CREATE DATABASE Clinical_Integration_DB;
GO

USE Clinical_Integration_DB;
GO

-- Main table to record clean lab results
CREATE TABLE LabResults (
    ResultId INT IDENTITY(1,1) PRIMARY KEY,
    MessageId VARCHAR(50) NOT NULL UNIQUE,
    SendingSiteCode VARCHAR(10) NOT NULL,
    SendingSiteName VARCHAR(100) NOT NULL,
    NHSNumber CHAR(10) NOT NULL,
    PatientName NVARCHAR(200) NOT NULL,
    TestName VARCHAR (100) NOT NULL, 
    TestValue DECIMAL (10, 2) NOT NULL, 
    Unit VARCHAR(20) NOT NULL,
    ProcessedAt DATETIME2 DEFAULT GETDATE()
);
GO

-- Table to log errors so no record is lost
CREATE TABLE ErrorLog(
    ErrorID INT IDENTITY(1,1) PRIMARY KEY,
    MessageId VARCHAR(50) NULL,
    FileName VARCHAR(255) NOT NULL, 
    ErrorReason VARCHAR(500) NOT NULL,
    RawPayload NVARCHAR(MAX) NULL,
    LoggedAt DATETIME2 DEFAULT GETDATE()
);
GO

-- Procedure to check duplicate entry, catch error and maintain data integrity
CREATE PROCEDURE usp_SaveLabResult
    @MessageId VARCHAR(50),
    @SendingSiteCode VARCHAR(10),
    @SendingSiteName VARCHAR(100),
    @NHSNumber CHAR(10),
    @PatientName NVARCHAR(200),
    @TestName VARCHAR (100), 
    @TestValue DECIMAL (10, 2), 
    @Unit VARCHAR(20),
    @StatusMessage VARCHAR(100) OUTPUT
AS 
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (SELECT 1 FROM LabResults WHERE MessageId = @MessageId)
    BEGIN
        SET @StatusMessage = 'DUPLICATE_SKIPPED';
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

        INSERT INTO LabResults(
            MessageId, SendingSiteCode, SendingSiteName,
            NHSNumber, PatientName, TestName, TestValue, Unit
        )
        VALUES (
            @MessageId, @SendingSiteCode, @SendingSiteName,
            @NHSNumber, @PatientName, @TestName, @TestValue, @Unit
        );

        COMMIT TRANSACTION;
        SET @StatusMessage = 'INSERTED';
    END TRY

    BEGIN CATCH
        IF @@TRANCOUNT >0
            ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO
    



