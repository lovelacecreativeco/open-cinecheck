# The machine `npm run ci:local` (scripts/ci-local.mjs) runs the CI steps on: what GitHub's ubuntu-latest and
# setup-node give .github/workflows/test.yml. The dependencies and Chromium stay cached until package-lock.json changes.
FROM node:22-bookworm
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
RUN npx playwright install --with-deps chromium
COPY . .
