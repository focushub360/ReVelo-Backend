export function getInspectionEligibility(inspections) {
  const latestByKind = new Map();
  const mechanicalReports = inspections.filter((inspection) => inspection.kind === 'mechanical');
  for (const inspection of inspections) {
    if (!['mechanical', 'structural'].includes(inspection.kind)) continue;
    const current = latestByKind.get(inspection.kind);
    if (!current || new Date(inspection.createdAt || 0) > new Date(current.createdAt || 0)) {
      latestByKind.set(inspection.kind, inspection);
    }
  }
  const latestReviewedMechanical = mechanicalReports
    .filter((inspection) => inspection.status === 'Reviewed')
    .sort((a, b) => new Date(b.reviewedAt || b.createdAt || 0) - new Date(a.reviewedAt || a.createdAt || 0))[0];
  const latestReinspectionRequest = mechanicalReports
    .filter((inspection) => inspection.status === 'Reinspection Required')
    .sort((a, b) => new Date(b.reviewedAt || b.createdAt || 0) - new Date(a.reviewedAt || a.createdAt || 0))[0];
  const reinspectionPending = latestReinspectionRequest &&
    (!latestReviewedMechanical ||
      new Date(latestReinspectionRequest.reviewedAt || latestReinspectionRequest.createdAt || 0) >
        new Date(latestReviewedMechanical.reviewedAt || latestReviewedMechanical.createdAt || 0));
  const latestMechanical = latestByKind.get('mechanical');
  const newerSubmissionPending = latestMechanical?.status === 'Submitted' &&
    latestReviewedMechanical &&
    new Date(latestMechanical.createdAt || 0) > new Date(latestReviewedMechanical.createdAt || 0);
  const mechanicalReviewed = Boolean(latestReviewedMechanical) && !reinspectionPending && !newerSubmissionPending;
  return {
    mechanicalReviewed,
    structuralReviewed: latestByKind.get('structural')?.status === 'Reviewed',
    criticalFaults: mechanicalReviewed
      ? latestReviewedMechanical.findings.filter((finding) => finding.result === 'Critical')
      : [],
  };
}

export function purchaseInspectionBlockReason(check) {
  if (!check.mechanicalReviewed) {
    return 'A reviewed Senior Technician inspection is required before purchase';
  }
  if (check.criticalFaults.length) {
    return 'Resolve critical inspection findings before purchase';
  }
  return null;
}
