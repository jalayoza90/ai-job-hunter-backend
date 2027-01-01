import {config,createApp} from './app.js';
const parsed=config.safeParse(process.env);
if(!parsed.success) throw Error('Invalid local configuration. Check '+parsed.error.issues.map(i=>i.path.join('.')).join(', '));
const app=await createApp(parsed.data);
app.enableShutdownHooks();
await app.listen(parsed.data.APP_PORT,parsed.data.APP_HOST);
