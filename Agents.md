# 代码改动要求
1. 完全复用对hongguo接口的封装，签名，和重试策略等。如需修改，必须经过我的确认
2. 我只定制，已只改android tv端，其它端不应该读和修改
3. 此项目fork自其它项目，把main分支同步到开发分支时，应该尽量避免冲突
4. 需兼容 android 6（遥控操作）和android tv 6
5. 重写 android 界面 和 手机遥控界面，但要sync源项目，因此要避免合并冲突
6. 精简test，去掉不必要的test, ci, review等