FROM apify/actor-node:22 AS builder

WORKDIR /usr/src/app
COPY package*.json ./
COPY tsconfig.base.json ./
COPY packages/core ./packages/core
COPY adapters/apify ./adapters/apify

RUN npm ci --workspace=@citeready/core --workspace=@citeready/apify-actor
RUN npx esbuild adapters/apify/src/main.ts --bundle --format=esm --platform=node --target=node22 --packages=external --outfile=adapters/apify/dist/main.js

FROM apify/actor-node:22

WORKDIR /usr/src/app
COPY --from=builder /usr/src/app/package.json ./
COPY --from=builder /usr/src/app/node_modules ./node_modules
COPY --from=builder /usr/src/app/adapters/apify/package.json ./adapters/apify/package.json
COPY --from=builder /usr/src/app/adapters/apify/dist ./adapters/apify/dist

CMD ["node", "adapters/apify/dist/main.js"]
