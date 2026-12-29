import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  outputFileTracingExcludes: { "*": ["./.data/**"] },
};

export default config;
