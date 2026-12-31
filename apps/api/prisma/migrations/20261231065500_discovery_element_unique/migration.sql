-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredElement_scanId_routeId_role_selectorHint_key" ON "DiscoveredElement"("scanId", "routeId", "role", "selectorHint");
