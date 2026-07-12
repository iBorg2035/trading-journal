// Minimal RFC4180-ish CSV tokenizer — handles quoted fields (embedded commas,
// newlines, escaped "" quotes) and strips a leading UTF-8 BOM (Excel/Sheets
// prepend one, which otherwise glues onto the first header and breaks column
// matching). Shared by every CSV importer in the app.
export function parseCSV(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuote = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuote) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') inQuote = false
      else cell += c
    } else {
      if (c === '"') inQuote = true
      else if (c === ',') { row.push(cell.trim()); cell = '' }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++
        row.push(cell.trim()); cell = ''
        if (row.some(c => c !== '')) rows.push(row)
        row = []
      } else cell += c
    }
  }
  row.push(cell.trim())
  if (row.some(c => c !== '')) rows.push(row)
  return rows
}
