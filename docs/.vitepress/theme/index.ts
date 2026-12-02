import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import { installAnalytics } from '../../utils/analytics'
import './globalStyle.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ router }) {
    installAnalytics(router)
  },
} satisfies Theme
