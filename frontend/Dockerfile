# Stage 1: Build
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json ./
COPY frontend/package.json ./frontend/
RUN npm install
COPY frontend/ ./frontend/
RUN npm run build --workspace=frontend

# Stage 2: Serve via Nginx
FROM nginx:alpine
COPY --from=build /app/frontend/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
