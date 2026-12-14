// The sidebar account view (an account id, 'all' or 'lead'), stored in a cookie the
// server reads (lib/accounts). Call router.refresh() afterwards.
export function setAccountView(id: string) {
  document.cookie = `tj_account=${id}; path=/; max-age=31536000; samesite=lax`
}
