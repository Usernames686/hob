// The desktop build maps the dynamic main.ts import to a separate server-main.mjs.
// Apply the engine environment before evaluating Pi or any of its extensions.
import { randomBytes } from "node:crypto";
import { applyEngineEnv } from "../../server/src/boot.ts";
import { resolveHome } from "../../server/src/config.ts";
import { prepareHome } from "../../server/src/layout.ts";

const home = resolveHome();
process.once("disconnect", () => process.kill(process.pid, "SIGTERM"));
prepareHome(home);
applyEngineEnv(process.env, home);
const { startHob, attachShutdownSignals } = await import("../../server/src/main.ts");
const server = await startHob({ home, initialPassword: randomBytes(32).toString("hex") });
attachShutdownSignals(server);
process.send?.({ port: server.port });
console.log(`Hob listening on port ${server.port}`);
