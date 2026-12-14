import { redirect } from 'next/navigation'

// The Notebook now lives at the bottom of the Journal (today's notes, or the
// day picked on the Journal calendar). Old links and bookmarks land there.
export default function NotebookPage() {
  redirect('/journal?focus=notebook')
}
