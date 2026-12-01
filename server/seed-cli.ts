// `npm run seed`: wipe the database and reload sample data.
import { openDb } from "./db";
import { resetAll, seedSampleData } from "./seed";

const db = openDb();
resetAll(db);
seedSampleData(db);
console.log("Seeded sample data.");
