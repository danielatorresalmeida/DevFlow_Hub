FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_DEMO_MODE=true VITE_API_BASE_URL=""
RUN npm run build

FROM nginx:stable-alpine
COPY deploy/demo/nginx.conf /etc/nginx/nginx.conf
COPY deploy/demo/demo-proxy.conf /etc/nginx/demo-proxy.conf
COPY --from=build /src/dist/ /usr/share/nginx/html/
USER 101:101
ENTRYPOINT ["nginx","-g","daemon off;"]
