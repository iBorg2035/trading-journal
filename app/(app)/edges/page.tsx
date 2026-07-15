import { createClient } from '@/lib/supabase/server'
import Header from '@/components/Header'
import EdgesClient from './EdgesClient'

export default async function EdgesPage() {
  const supabase = await createClient()

  const { data: signals } = await supabase
    .from('edge_signals')
    .select('id, date, tool, display_name, signal_type, side, strategy, raw_output, vix, created_at')
    .order('created_at', { ascending: false })
    .limit(200)

  return (
    <>
      <Header title="Edge Signals" />
      <div className="flex-1 overflow-y-auto p-8">
        <EdgesClient signals={signals ?? []} />
      </div>
    </>
  )
}
