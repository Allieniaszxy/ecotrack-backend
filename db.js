// One Prisma client for the whole process. api.js and index.js share it, which
// matters when both run together in a single hosted service (server.js): it
// keeps the number of database connections low.
const { PrismaClient } = require("@prisma/client");

module.exports = new PrismaClient();
