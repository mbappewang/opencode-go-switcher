import { Plugin } from "@opencode/plugin/gui"
import switcher from "./gui/icons/switcher.svg?raw"

const I18N = {
  en: { title: "OpenCode Go accounts" },
  zh: { title: "OpenCode Go 账号" },
}

export default Plugin.define({
  icons: { switcher },
  i18n: I18N,
  setup() {},
})
