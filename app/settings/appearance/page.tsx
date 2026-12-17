'use client'

import { useAppearance } from '@/components/theme-provider'
import type { AppearanceDensity, AppearanceTextSize, AppearanceTheme } from '@/lib/db'

const THEMES: { value: AppearanceTheme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

const SIZES: { value: AppearanceTextSize; label: string }[] = [
  { value: 's', label: 'S' },
  { value: 'default', label: 'Default' },
  { value: 'l', label: 'L' },
  { value: 'xl', label: 'XL' },
]

const DENSITIES: { value: AppearanceDensity; label: string }[] = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
]

export default function AppearanceSettingsPage() {
  const { prefs, setPrefs, ready } = useAppearance()

  return (
    <div className="space-y-8" data-testid="appearance-settings">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-lg font-semibold">Theme</h2>
        <p className="mt-1 text-sm text-slate-500">
          Preference is stored in the <code>mm_prefs</code> cookie (and <code>user_settings</code> when logged in). An
          inline script applies it before paint to avoid a flash.
        </p>
        <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button
              key={t.value}
              type="button"
              data-testid={'theme-' + t.value}
              aria-pressed={prefs.theme === t.value}
              disabled={!ready}
              onClick={() => setPrefs({ theme: t.value })}
              className={
                'rounded-xl border px-3 py-2 text-sm font-medium ' +
                (prefs.theme === t.value
                  ? 'border-[#18453B] bg-[#18453B] text-white'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200')
              }
            >
              {t.label}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-lg font-semibold">Text size</h2>
        <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Text size">
          {SIZES.map((s) => (
            <button
              key={s.value}
              type="button"
              data-testid={'text-size-' + s.value}
              aria-pressed={prefs.text_size === s.value}
              onClick={() => setPrefs({ text_size: s.value })}
              className={
                'rounded-xl border px-3 py-2 text-sm font-medium ' +
                (prefs.text_size === s.value
                  ? 'border-[#18453B] bg-[#18453B] text-white'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200')
              }
            >
              {s.label}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-lg font-semibold">Accessibility & density</h2>
        <div className="mt-4 space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="reduced-motion"
              checked={prefs.reduced_motion}
              onChange={(e) => setPrefs({ reduced_motion: e.target.checked })}
            />
            Reduced motion
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="high-contrast"
              checked={prefs.high_contrast}
              onChange={(e) => setPrefs({ high_contrast: e.target.checked })}
            />
            High contrast
          </label>
          <div className="flex flex-wrap gap-2 pt-2" role="radiogroup" aria-label="Density">
            {DENSITIES.map((d) => (
              <button
                key={d.value}
                type="button"
                data-testid={'density-' + d.value}
                aria-pressed={prefs.density === d.value}
                onClick={() => setPrefs({ density: d.value })}
                className={
                  'rounded-xl border px-3 py-2 text-sm font-medium ' +
                  (prefs.density === d.value
                    ? 'border-[#18453B] bg-[#18453B] text-white'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200')
                }
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
