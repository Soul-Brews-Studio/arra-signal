// A stand-in delivery command for chat-bridge tests: appends its one argument to $RECORD_FILE.
import { appendFileSync } from 'node:fs';
appendFileSync(process.env.RECORD_FILE!, `${process.argv[2]}\n---\n`);
