# ZenithPC 自建皮肤库 API 文档

## 文件
`skinlib-api.php` — 单文件 PHP 后端，零依赖，使用 SQLite 存储。

## 部署
1. 将 `skinlib-api.php` 放到 Web 服务器的任意目录下
2. 确保 PHP 版本 ≥ 8.0，已启用 `pdo_sqlite` 扩展
3. 首次访问时会自动创建 `skinlib.db` 数据库文件
4. 图片存储于 `{php_file所在目录}/assets/skins/{tid}.png` 和 `assets/capes/{tid}.png`

## 环境变量
| 变量 | 默认值 | 说明 |
|------|--------|------|
| `ZENITH_DB_PATH` | `./skinlib.db` | SQLite 数据库路径 |
| `ZENITH_TOKEN_TTL` | `7200` | Token 有效期秒数（2小时） |

## API 端点

### 用户认证

#### 注册 `POST /register`
```json
// Request
{ "username": "player1", "password": "123456", "email": "a@b.com" }

// Response
{ "ok": true, "token": "hex_string", "user": { "id": 1, "username": "player1", "email": "a@b.com" } }
```

#### 登录 `POST /login`
```json
// Request
{ "username": "player1", "password": "123456" }

// Response
同注册
```

#### 查看当前用户 `GET /me`
```json
// Headers: Authorization: Bearer <token>
// Response
{ "ok": true, "user": { "id": 1, "username": "player1", "email": "a@b.com" } }
```

#### 登出 `POST /logout`
```json
// Headers: Authorization: Bearer <token>
// Response
{ "ok": true }
```

### 皮肤列表

#### 获取皮肤列表 `GET /skins`
```
?search=关键词&sort=time|likes&page=1&limit=20
```
```json
// Response
{
  "ok": true,
  "data": [
    {
      "id": 1, "tid": "skin-a1b2c3d4", "uploader_id": 1,
      "name": "My Skin", "description": "描述",
      "model": "classic", "image_url": "/assets/skins/skin-a1b2c3d4.png",
      "price": 0, "likes": 10, "downloads": 5, "created_at": 1700000000
    }
  ],
  "page": 1, "total": 100, "pages": 5
}
```

#### 上传皮肤 `POST /skins`
```
Headers: Authorization: Bearer <token>, Content-Type: multipart/form-data
Form fields:
  - file: PNG/JPEG/WebP 图片（≤5MB）
  - name: 名称
  - description: 描述（可选）
  - model: classic | slim（可选，默认 classic）
  - price: 价格（可选，默认 0）

Response:
{ "ok": true, "tid": "skin-abcdef12", "url": "/assets/skins/skin-abcdef12.png" }
```

#### 单个皮肤详情 `GET /skins/{tid}`
```json
// Response
{ "ok": true, "data": { /* 同列表项结构 */ } }
```

#### 点赞 `POST /skins/{tid}/like`
```json
// Headers: Authorization: Bearer <token>
// Response
{ "ok": true }
```

#### 删除皮肤 `DELETE /skins/{tid}`
```json
// Headers: Authorization: Bearer <token>
// Response
{ "ok": true }
```

### 披风列表（与皮肤结构相同）

| 端点 | 方法 | 说明 |
|------|------|------|
| `/capes` | GET | 获取披风列表 |
| `/capes` | POST | 上传披风 |
| `/capes/{tid}` | GET | 单个披风详情 |
| `/capes/{tid}/like` | POST | 点赞 |
| `/capes/{tid}` | DELETE | 删除 |

### 文件访问
- 皮肤图片：`{base_url}/assets/skins/{tid}.png`
- 披风图片：`{base_url}/assets/capes/{tid}.png`

## 安全提示
- 生产环境建议通过 Web 服务器（Nginx/Apache）添加额外的身份验证
- Token 默认有效期 2 小时，可在 `.htaccess` 或服务器配置中设置 `ZENITH_TOKEN_TTL`
- 建议启用 HTTPS
