FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY backend/package.json ./backend/
RUN npm install
COPY backend/ ./backend/
EXPOSE 4000
ENV PORT=4000
CMD ["npm", "start", "--workspace=backend"]
