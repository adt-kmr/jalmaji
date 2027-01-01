// Local development with the full platform: uses the database from docker-compose.yml unless DATABASE_URL is set.
// E-mails are not sent: their text, with the confirmation links, appears in this log.
process.env.DATABASE_URL ||= 'postgres://aquora:aquora@127.0.0.1:5432/aquora';
await import('../server.js');
