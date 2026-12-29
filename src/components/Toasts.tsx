import { useRef, useState } from 'react'

export interface ToastItem { id: number; text: string; error?: boolean }

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const seq = useRef(0)
  const push = (text: string, error = false) => {
    const id = ++seq.current
    setToasts((prev) => [...prev, { id, text, error }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 2400)
  }
  return { toasts, push }
}

export default function Toasts({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={'toast' + (t.error ? ' toast-error' : '')}>{t.text}</div>)}
    </div>
  )
}
