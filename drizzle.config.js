// Drizzle Kit configuration for generating committed SQL migrations.
/** @type {import('drizzle-kit').Config} */
module.exports = {
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
};
