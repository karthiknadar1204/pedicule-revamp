import { readApiConfig } from "@repo/config";
import { createApp } from "./app";

export const config = readApiConfig(process.env);
export default createApp(config.BUILD_REVISION);
