import { config } from "dotenv";

/** Set ENV_FILE to point a script at the live app instead of local settings. */
const file = process.env.ENV_FILE;
config({ path: file ? [file] : [".env.local", ".env"], quiet: true });
