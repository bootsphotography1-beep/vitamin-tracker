import { defineConfig, mergeConfig } from "vite";
import app from "../../vite.config";

// This entry point is used only for the Simulator evidence bundle. The
// production bundle has neither fixture storage writes nor a controller probe.
export default mergeConfig(app, defineConfig({
  plugins: [{
    name: "mascot-motion-simulator-fixtures",
    enforce: "pre",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html.replace('<script type="module" src="/src/main.tsx"></script>',
          '<script type="module" src="/qa/mascot-motion/sim-fixtures.ts"></script>');
      },
    },
    transform(code, id) {
      if (id.endsWith("/mascot/useMascotController.ts")) {
        return code.replace("ref.current = controller;", "ref.current = controller; Object.assign(window, { mascotFixtureController: controller });");
      }
      if (id.endsWith("/state/AppStateContext.tsx")) {
        return code.replace(
          'reduce({ type: "reloadDiary", diary: clean.diary, external: { state: clean, rev: snapshot.stamp } });',
          'reduce({ type: "reloadDiary", diary: clean.diary });',
        );
      }
      return;
    },
  }],
}));
