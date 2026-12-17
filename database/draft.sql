CREATE PROCEDURE usp_LogError
    @MessageId VARCHAR(50) NULL,
    @FileName VARCHAR(255) NOT NULL,
    @ErrorReason VARCHAR(500) NOT NULL,
    @RawPayload NVARCHAR(MAX) NULL,
    @LoggedAt DATETIME2,
    @NewErrorId INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;

    INSERT INTO ErrorLog (MessageId, FileName, ErrorReason, RawPayload)
    VALUES (@MessageId, @FileName, @ErrorReason, @RawPayload);

    SET @NewErrorId = SCOPE_IDENTITY();
END  
GO;  
