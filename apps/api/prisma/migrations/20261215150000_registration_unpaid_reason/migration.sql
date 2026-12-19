-- AlterTable
ALTER TABLE "EventRegistration" ADD COLUMN     "unpaidConfirmReason" TEXT,
ADD COLUMN     "unpaidConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "unpaidConfirmedById" TEXT;
