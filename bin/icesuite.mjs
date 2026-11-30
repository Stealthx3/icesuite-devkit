#!/usr/bin/env node
// icesuite — one command for the IceSuite standards' tools. Run `icesuite help`.
import { main } from '../lib/cli.mjs';

process.exitCode = await main(process.argv.slice(2));
