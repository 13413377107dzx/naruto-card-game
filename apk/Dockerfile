# Use Node.js 18 Alpine for smallest image
FROM node:18-alpine

# Create app directory
WORKDIR /app

# Copy package files first (better layer caching)
COPY package.json ./

# Install dependencies
RUN npm install --production

# Copy app source
COPY . .

# Create data directory for SQLite
RUN mkdir -p /data

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/api/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start the app
CMD ["node", "server.js"]