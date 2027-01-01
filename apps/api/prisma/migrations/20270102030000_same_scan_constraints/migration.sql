-- Keep child rows on the same scan as the parent they point to.
CREATE TRIGGER "DiscoveredElement_scan_matches_route_insert"
BEFORE INSERT ON "DiscoveredElement"
FOR EACH ROW
WHEN (SELECT "scanId" FROM "DiscoveredRoute" WHERE "id" = NEW."routeId") IS NOT NEW."scanId"
BEGIN
  SELECT RAISE(ABORT, 'DiscoveredElement.scanId must match the route scan.');
END;

CREATE TRIGGER "DiscoveredElement_scan_matches_route_update"
BEFORE UPDATE OF "scanId", "routeId" ON "DiscoveredElement"
FOR EACH ROW
WHEN (SELECT "scanId" FROM "DiscoveredRoute" WHERE "id" = NEW."routeId") IS NOT NEW."scanId"
BEGIN
  SELECT RAISE(ABORT, 'DiscoveredElement.scanId must match the route scan.');
END;

CREATE TRIGGER "Evidence_finding_same_scan_insert"
BEFORE INSERT ON "Evidence"
FOR EACH ROW
WHEN NEW."findingId" IS NOT NULL
  AND (SELECT "scanId" FROM "Finding" WHERE "id" = NEW."findingId") IS NOT NEW."scanId"
BEGIN
  SELECT RAISE(ABORT, 'Evidence.findingId must belong to the same scan.');
END;

CREATE TRIGGER "Evidence_finding_same_scan_update"
BEFORE UPDATE OF "scanId", "findingId" ON "Evidence"
FOR EACH ROW
WHEN NEW."findingId" IS NOT NULL
  AND (SELECT "scanId" FROM "Finding" WHERE "id" = NEW."findingId") IS NOT NEW."scanId"
BEGIN
  SELECT RAISE(ABORT, 'Evidence.findingId must belong to the same scan.');
END;

CREATE TRIGGER "Scan_parent_same_application_insert"
BEFORE INSERT ON "Scan"
FOR EACH ROW
WHEN NEW."parentScanId" IS NOT NULL
  AND (SELECT "targetApplicationId" FROM "Scan" WHERE "id" = NEW."parentScanId") IS NOT NEW."targetApplicationId"
BEGIN
  SELECT RAISE(ABORT, 'Scan.parentScanId must belong to the same application.');
END;

CREATE TRIGGER "Scan_parent_same_application_update"
BEFORE UPDATE OF "parentScanId", "targetApplicationId" ON "Scan"
FOR EACH ROW
WHEN NEW."parentScanId" IS NOT NULL
  AND (SELECT "targetApplicationId" FROM "Scan" WHERE "id" = NEW."parentScanId") IS NOT NEW."targetApplicationId"
BEGIN
  SELECT RAISE(ABORT, 'Scan.parentScanId must belong to the same application.');
END;

CREATE TRIGGER "Scan_standard_same_application_insert"
BEFORE INSERT ON "Scan"
FOR EACH ROW
WHEN NEW."standardScanId" IS NOT NULL
  AND (SELECT "targetApplicationId" FROM "Scan" WHERE "id" = NEW."standardScanId") IS NOT NEW."targetApplicationId"
BEGIN
  SELECT RAISE(ABORT, 'Scan.standardScanId must belong to the same application.');
END;

CREATE TRIGGER "Scan_standard_same_application_update"
BEFORE UPDATE OF "standardScanId", "targetApplicationId" ON "Scan"
FOR EACH ROW
WHEN NEW."standardScanId" IS NOT NULL
  AND (SELECT "targetApplicationId" FROM "Scan" WHERE "id" = NEW."standardScanId") IS NOT NEW."targetApplicationId"
BEGIN
  SELECT RAISE(ABORT, 'Scan.standardScanId must belong to the same application.');
END;
