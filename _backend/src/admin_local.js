// The admin page, run ONLY on Saman's Mac:  npm run admin  →  http://127.0.0.1:8788
//
// `wrangler dev` runs this on the Mac, listening on 127.0.0.1 only, with the
// D1 binding pointed at the real (remote) database through the Cloudflare
// login on this computer. It is never deployed: admin.wrangler.toml exists only
// for `wrangler dev`, and the public Worker (src/index.js) has no admin routes.

import { json, HttpError } from "./util.js";
import { adminPage, handleAdminApi } from "./admin.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/" || url.pathname === "/admin" || url.pathname === "/admin/") return adminPage();
      if (url.pathname.startsWith("/admin/api/")) return await handleAdminApi(request, env, url);
      throw new HttpError(404, "Not found");
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err && err.stack ? err.stack : err);
      return json({ result: "error", error: status === 500 ? "Internal error" : err.message }, status);
    }
  },
};
