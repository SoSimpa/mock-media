'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const TABS = [
  { href: '/settings/account', label: 'Account' },
  { href: '/settings/appearance', label: 'Appearance' },
]

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Settings</h1>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        Account security and how Mock Media looks.
      </p>
      <nav className="mt-4 flex gap-1 border-b border-slate-200 dark:border-slate-800" aria-label="Settings sections">
        {TABS.map((t) => {
          const active = pathname === t.href
          return (
            <Link
              key={t.href}
              href={t.href}
              data-testid={'settings-tab-' + t.label.toLowerCase()}
              className={
                'px-3 py-2 text-sm font-medium ' +
                (active
                  ? 'border-b-2 border-[#18453B] text-[#18453B] dark:border-emerald-400 dark:text-emerald-400'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100')
              }
            >
              {t.label}
            </Link>
          )
        })}
      </nav>
      <div className="mt-6">{children}</div>
    </div>
  )
}
