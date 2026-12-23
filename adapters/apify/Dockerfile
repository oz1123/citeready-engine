FROM apify/actor-node:22 AS builder

WORKDIR /usr/src/app
COPY package*.json ./
COPY tsconfig.base.json ./
COPY packages/core ./packages/core
COPY apps/worker/package.json ./apps/worker/package.json
COPY adapters/shared ./adapters/shared
COPY adapters/apify ./adapters/apify
COPY adapters/mcpize/package.json ./adapters/mcpize/package.json

# Include workspace root so root devDependencies (esbuild) are installed cleanly
RUN npm ci --include-workspace-root --workspace=@citeready/core --workspace=@citeready/apify-actor
RUN npx esbuild adapters/apify/src/main.ts --bundle --format=esm --platform=node --target=node22 --external:apify --outfile=adapters/apify/dist/main.js

FROM apify/actor-node:22

WORKDIR /usr/src/app
COPY package*.json ./
COPY packages/core/package.json ./packages/core/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY adapters/apify/package.json ./adapters/apify/package.json
COPY adapters/mcpize/package.json ./adapters/mcpize/package.json
RUN npm ci --omit=dev --workspace=@citeready/apify-actor

COPY --from=builder /usr/src/app/adapters/apify/dist ./adapters/apify/dist

CMD ["node", "adapters/apify/dist/main.js"]
