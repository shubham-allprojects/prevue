export async function invalidateScanWorkspace(
  queryClient: {
    invalidateQueries: (filters: { queryKey: readonly unknown[] }) => Promise<unknown>;
  },
  scanId?: string,
) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['scans'] }),
    queryClient.invalidateQueries({ queryKey: ['applications'] }),
    queryClient.invalidateQueries({ queryKey: ['findings'] }),
    scanId ? queryClient.invalidateQueries({ queryKey: ['scan', scanId] }) : Promise.resolve(),
    scanId ? queryClient.invalidateQueries({ queryKey: ['findings', { scanId }] }) : Promise.resolve(),
  ]);
}
