-- Public API rate-limit counters survive process restarts.
CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "count" INTEGER NOT NULL,
    "resetAt" INTEGER NOT NULL,
    CONSTRAINT "RateLimitBucket_count_check" CHECK ("count" >= 1),
    CONSTRAINT "RateLimitBucket_resetAt_check" CHECK ("resetAt" >= 0)
);

CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket"("resetAt");
