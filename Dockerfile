# ==================== 阶段 1：Builder（编译与 Prisma 引擎构建车间） ====================
FROM node:20-alpine AS builder

WORKDIR /app

# 【避坑 1】Alpine 极简系统默认不含 OpenSSL，Prisma 必须依赖它才能生成并运行引擎！
RUN apk add --no-cache openssl

# 优先只拷贝依赖声明与 schema，利用 Docker 分层缓存机制（只要没装新包，下次秒过！）
COPY package*.json ./
COPY prisma ./prisma/

# 使用 npm ci 严格按 package-lock.json 安装全量依赖（含 @nestjs/cli 和 typescript）
RUN npm ci

# 拷贝其余业务源码（node_modules 和 .env 已被 .dockerignore 拦截）
COPY . .

# 在 Linux Alpine 环境下生成匹配当前系统的 Prisma Client (linux-musl-openssl-3.0.x)
RUN npx prisma generate

# 编译 TypeScript 源码到 dist/
RUN npm run build


# ==================== 阶段 2：Runner（极简纯净生产运行环境） ====================
FROM node:20-alpine AS runner

WORKDIR /app

# 运行时同样需要 openssl 供 Prisma 查询引擎调用
RUN apk add --no-cache openssl

# 声明为生产环境
ENV NODE_ENV=production

# 只拷贝 package*.json 并安装纯生产依赖（彻底剔除 typescript、eslint、nest-cli 等庞大开发包）
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci --omit=dev && npm cache clean --force

# 从 builder 车间精准拷贝编译后的产物、Prisma 生成的客户端引擎，以及静态前端目录 public
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/public ./public

# 暴露容器监听端口
EXPOSE 3000

# 【避坑 2】直接用 node 作为 PID 1 启动，确保你之前在 package.json 验证过的真实路径 dist/src/main
# (注：如果你本地 npm run build 产物直接是 dist/main.js，这里对应改成 "dist/main")
CMD ["node", "dist/src/main"]