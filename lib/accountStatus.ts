// Account status helpers shared by server pages and client components (no server-only
// or client-only imports here, so both sides can call them).

// Failed (breached) and closed accounts move into their own collapsed section in
// Settings, so the main list is only accounts you still trade.
export const isRetired = (status: string) => status === 'failed' || status === 'closed'
