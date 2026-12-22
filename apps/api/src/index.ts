import { readApiConfig } from "@repo/config";
import { openDatabase } from "@repo/db";
import { createApp } from "./app";

export const config = readApiConfig(process.env);
export const database = openDatabase(config);
export default createApp(config.BUILD_REVISION, database);
