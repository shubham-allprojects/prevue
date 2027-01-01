import type { PrismaService } from '../src/prisma/prisma.service.js';

// Scan self-references use ON DELETE RESTRICT, so linked scans must be unlinked before delete.
export async function deleteScansForApplications(
  prisma: PrismaService,
  applicationIds: string[],
): Promise<void> {
  if (applicationIds.length === 0) {
    return;
  }

  await prisma.scan.updateMany({
    where: { targetApplicationId: { in: applicationIds } },
    data: { parentScanId: null, standardScanId: null },
  });
  await prisma.scan.deleteMany({
    where: { targetApplicationId: { in: applicationIds } },
  });
}
