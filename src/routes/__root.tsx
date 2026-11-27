/// <reference types="vite/client" />
import type { ReactNode } from 'react'
import mantineCoreStyles from '@mantine/core/styles.css?url'
import { createRootRoute, HeadContent, Scripts } from '@tanstack/react-router'
import { ColorSchemeScript, mantineHtmlProps, MantineProvider } from '@mantine/core'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Load Trace' },
    ],
    links: [{ rel: 'stylesheet', href: mantineCoreStyles }],
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" {...mantineHtmlProps}>
      <head>
        <ColorSchemeScript defaultColorScheme="auto" />
        <HeadContent />
      </head>
      <body>
        <MantineProvider defaultColorScheme="auto">{children}</MantineProvider>
        <Scripts />
      </body>
    </html>
  )
}
