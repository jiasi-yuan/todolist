# 待办清单

多人实时共享的待办清单。网页放在 GitHub Pages,数据和登录在 Supabase。

- `index.html` 页面本体
- `config.js` 后台地址和 publishable key(公开可放,不要放 secret / service_role key)
- `adapter.js` 登录和数据同步
- `supabase.js` Supabase 官方 JS 库
- `supabase/schema.sql` 数据库结构和权限规则(在 Supabase 的 SQL Editor 里运行一次)

更新页面只需要替换这几个文件,数据库不用重新设置。
