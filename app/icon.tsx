import { ImageResponse } from 'next/og'

export const size = { width: 32, height: 32 }
export const contentType = 'image/png'

/** Mock Media favicon — Spartan-green tile with an M. */
export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#18453B',
          color: 'white',
          fontSize: 20,
          fontWeight: 700,
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
          borderRadius: 6,
        }}
      >
        M
      </div>
    ),
    { ...size },
  )
}
