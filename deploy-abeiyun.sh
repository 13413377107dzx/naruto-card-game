#!/bin/bash
# ============================================================
# 火影抽卡同步助手 - 阿贝云一键部署脚本
# 适用系统: CentOS 7/8, Ubuntu 18.04/20.04/22.04
# 阿贝云免费配置: 1核 / 1GB RAM / 5Mbps 带宽
# ============================================================

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

APP_DIR="/home/naruto-card-game"
APP_PORT=3000
NODE_VERSION="18"

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  火影抽卡 - 阿贝云部署脚本${NC}"
echo -e "${GREEN}========================================${NC}"

# ---------- 1. 检测系统 ----------
echo -e "\n${YELLOW}[1/7] 检测系统环境...${NC}"
if [ -f /etc/os-release ]; then
    . /etc/os-release
    OS=$ID
    echo "系统: $NAME"
else
    echo -e "${RED}无法检测系统，请手动安装依赖${NC}"
    exit 1
fi

# ---------- 2. 安装 Node.js ----------
echo -e "\n${YELLOW}[2/7] 安装 Node.js ${NODE_VERSION}...${NC}"
if command -v node &>/dev/null; then
    CURRENT_NODE=$(node -v)
    echo "Node.js 已安装: $CURRENT_NODE"
else
    echo "正在安装 Node.js ${NODE_VERSION}..."
    if [ "$OS" = "ubuntu" ] || [ "$OS" = "debian" ]; then
        curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | sudo -E bash -
        sudo apt-get install -y nodejs
    elif [ "$OS" = "centos" ] || [ "$OS" = "rhel" ] || [ "$OS" = "fedora" ]; then
        curl -fsSL https://rpm.nodesource.com/setup_${NODE_VERSION}.x | sudo bash -
        sudo yum install -y nodejs
    else
        echo -e "${RED}不支持的系统: $OS，请手动安装 Node.js${NC}"
        exit 1
    fi
    echo -e "${GREEN}Node.js 安装完成: $(node -v)${NC}"
fi

# ---------- 3. 安装 PM2（进程守护） ----------
echo -e "\n${YELLOW}[3/7] 安装 PM2 进程守护...${NC}"
if command -v pm2 &>/dev/null; then
    echo "PM2 已安装: $(pm2 -v)"
else
    sudo npm install -g pm2
    echo -e "${GREEN}PM2 安装完成${NC}"
fi

# ---------- 4. 创建应用目录 ----------
echo -e "\n${YELLOW}[4/7] 创建应用目录...${NC}"
mkdir -p ${APP_DIR}
echo "应用目录: ${APP_DIR}"

# ---------- 5. 上传代码（提示用户手动上传） ----------
echo -e "\n${YELLOW}[5/7] 检查代码文件...${NC}"
if [ ! -f "${APP_DIR}/server.js" ]; then
    echo -e "${RED}未检测到 server.js${NC}"
    echo -e "${YELLOW}请将项目文件上传到 ${APP_DIR}，然后重新运行此脚本${NC}"
    echo ""
    echo "上传方法（在你本地电脑执行）:"
    echo "  scp -r apk/* root@你的服务器IP:${APP_DIR}/"
    echo ""
    echo "或者使用 Git 拉取:"
    echo "  cd ${APP_DIR}"
    echo "  git clone https://github.com/你的用户名/naruto_card_game.git ."
    echo ""
    exit 1
fi
echo -e "${GREEN}代码文件已就绪${NC}"

# ---------- 6. 安装依赖并启动 ----------
echo -e "\n${YELLOW}[6/7] 安装项目依赖...${NC}"
cd ${APP_DIR}
npm install --production

echo -e "\n${YELLOW}[7/7] 启动应用...${NC}"
# 先停止旧实例
pm2 delete naruto-card 2>/dev/null || true

# 使用 PM2 启动
pm2 start server.js \
    --name naruto-card \
    --env production \
    --max-memory-restart 300M

# 设置开机自启
pm2 save
pm2 startup systemd -u $(whoami) --hp $HOME 2>/dev/null || true

# ---------- 完成 ----------
echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  部署完成！${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo -e "应用地址: ${YELLOW}http://$(curl -s ifconfig.me 2>/dev/null || echo '你的服务器IP'):${APP_PORT}${NC}"
echo -e "健康检查: ${YELLOW}http://$(curl -s ifconfig.me 2>/dev/null || echo '你的服务器IP'):${APP_PORT}/api/health${NC}"
echo ""
echo "常用命令:"
echo "  pm2 status          - 查看应用状态"
echo "  pm2 logs naruto-card - 查看日志"
echo "  pm2 restart naruto-card - 重启应用"
echo "  pm2 stop naruto-card - 停止应用"
echo ""
echo -e "${YELLOW}提示: 如果外网无法访问，请检查阿贝云安全组是否开放了 ${APP_PORT} 端口${NC}"