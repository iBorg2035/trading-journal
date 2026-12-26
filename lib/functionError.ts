// What one of the online functions (supabase/functions) said went wrong. They answer
// {"error": "..."}, but supabase-js's own message is only "returned a non-2xx status code".
export async function functionError(error: unknown): Promise<string> {
  const { message, context } = error as { message: string; context?: Response }
  try {
    const body = await context?.json()
    if (body?.error) return body.error
  } catch { /* no answer from the function: keep the general message */ }
  return message
}
