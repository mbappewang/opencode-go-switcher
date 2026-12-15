import { Plugin } from "@opencode/plugin"
import { Switcher } from "./rpc.ts"
import { createService, SwitchError } from "./server/service.ts"

const EVENT_TYPES = [
  "credential.switched",
  "credential.updated",
  "integration.updated",
  "config.updated",
] as const

export default Plugin.define({
  id: "opencode-go-switcher",
  async setup(ctx) {
    const controller = new AbortController()
    const service = createService({
      integration: ctx.integration,
      credential: ctx.credential,
    })
    const registration = await ctx.rpc.register(Switcher, {
      status: (input) => service.status(input as { force?: boolean }),
      switchAccount: async (input, call) => {
        const { credentialID } = input as { credentialID: string }
        try {
          return { state: await service.switchAccount(credentialID) }
        } catch (error) {
          if (error instanceof SwitchError) {
            return call.error(
              error.code,
              error.code === "not_found" ? "Credential not found" : "Could not activate credential",
              { credentialID },
            )
          }
          throw error
        }
      },
      refresh: async (input) => ({
        state: await service.refresh(input as { credentialID?: string }),
      }),
    })
    service.setEmit((reason) => registration.events.emit("changed", { reason }))

    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: EVENT_TYPES, signal: controller.signal })) {
          void service.handleEvent(event).catch(() => {})
        }
      } catch {}
    })()

    let disposed = false
    return async () => {
      if (disposed) return
      disposed = true
      controller.abort()
      service.dispose()
      await registration.dispose?.()
    }
  },
})
