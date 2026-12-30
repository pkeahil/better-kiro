/* @refresh reload */
import { render } from '@solidjs/web'
import App from './App.tsx'
import { preloadHighlighting } from './preload.ts'

const root = document.getElementById('root')

render(() => <App />, root!)
preloadHighlighting()
