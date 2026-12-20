-- Discord thread ids now name the tenant's Discord app ("discord:<app>~<server>:<channel>"), so
-- each conversation stays with the app it came through. Existing ids get their connection's app.
UPDATE "conversations" AS c
SET "adapter_thread_id" = 'discord:' || conn."external_identity" || '~' || substring(c."adapter_thread_id" from 9)
FROM "connections" AS conn
WHERE c."connection_id" = conn."id" AND conn."platform" = 'discord'
  AND c."adapter_thread_id" LIKE 'discord:%' AND split_part(c."adapter_thread_id", ':', 2) NOT LIKE '%~%';
--> statement-breakpoint
UPDATE "interactions" AS i
SET "origin_adapter_thread_id" = c."adapter_thread_id"
FROM "conversations" AS c
WHERE i."origin_conversation_id" = c."id" AND i."origin_adapter_thread_id" <> c."adapter_thread_id"
  AND c."adapter_thread_id" LIKE 'discord:%';
