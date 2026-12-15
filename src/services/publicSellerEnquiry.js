export function normalizeSellerEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  return email || undefined;
}
