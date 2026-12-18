import type { VitePressConfig, VitePressNav } from '@/types/common'

const EXPLORE_FRONT_PATH = '/pages/explore/frontend'
const EXPLORE_OTHERS_PATH = '/pages/explore/others'
const EXPLORE_OPTIMIZE_PATH = '/pages/explore/optimize'
const EXPLORE_SHARE_PATH = '/pages/explore/share'

const otherExploreItems = [
  { text: 'express中配置log4js', link: `${EXPLORE_OTHERS_PATH}/express中配置log4js` },
  { text: '物理机安装Linux同时实现内网穿透', link: `${EXPLORE_OTHERS_PATH}/物理机安装Linux同时实现内网穿透` },
  { text: 'Centos分区合并', link: `${EXPLORE_OTHERS_PATH}/Centos分区合并` },
  { text: 'Centos挂载硬盘', link: `${EXPLORE_OTHERS_PATH}/Centos挂载硬盘` },
  { text: 'Github常用api', link: `${EXPLORE_OTHERS_PATH}/Github常用api` },
  { text: '常用docker配置', link: `${EXPLORE_OTHERS_PATH}/常用docker配置`},
  { text: '公网访问(DDNS+IPV6)', link: `${EXPLORE_OTHERS_PATH}/公网访问(DDNS+IPV6)`},
  {
    text: '前端语音识别探索',
    link: `${EXPLORE_FRONT_PATH}/前端语音识别探索`
  },
  {
    text: '24小时直播推流探索',
    link: `${EXPLORE_OTHERS_PATH}/24小时直播推流`
  },
  {
    text: '软路由探索',
    link: `${EXPLORE_OTHERS_PATH}/软路由探索`
  },
  {
    text: '家用摄像头本地存储和查看',
    link: `${EXPLORE_OTHERS_PATH}/家用摄像头本地存储和查看`
  },
  {
    text: '客户端控制服务端下电影',
    link: `${EXPLORE_OTHERS_PATH}/客户端控制服务端下电影`
  }
]

export function sidebarExplore(): VitePressConfig[] {
  return [
    {
      text: '前端探索',
      collapsed: false,
      items: [
        { text: 'eslint和prettier配置', link: `${EXPLORE_FRONT_PATH}/eslint和prettier配置` },
        { text: '生成脚本执行记录并发布npm包', link: `${EXPLORE_OTHERS_PATH}/生成脚本执行记录并发布npm包` },
        { text: 'arco-design简单使用记录', link: `${EXPLORE_FRONT_PATH}/arco-design简单使用记录` },
        { text: '前端项目部署方案', link: `${EXPLORE_FRONT_PATH}/前端项目部署方案` },
        { text: '同构渲染', link: `${EXPLORE_FRONT_PATH}/同构渲染` },
        { text: '浏览器和服务器间交互', link: `${EXPLORE_FRONT_PATH}/浏览器和服务器间通信` },
        { text: '基于AST的循环引用检测', link: `${EXPLORE_FRONT_PATH}/基于AST的循环引用检测` },
        { text: '前端业务埋点实现', link: `${EXPLORE_FRONT_PATH}/前端业务埋点实现` },
        { text: '前端路由状态保持', link: `${EXPLORE_FRONT_PATH}/前端路由状态保持` },
        { text: 'Spline交互新尝试', link: `${EXPLORE_FRONT_PATH}/Spline交互新尝试` },
        { text: '前端控制并发上传请求个数', link: `${EXPLORE_FRONT_PATH}/前端控制并发上传请求个数` },
        { text: 'Canvas绘制图片与下载', link: `${EXPLORE_FRONT_PATH}/Canvas绘制层叠图片与下载` },
      ]
    },
    {
      text: '开发记录&性能优化',
      collapsed: false,
      items: [
        { text: '处理主题包切换主题多余刷新', link: `${EXPLORE_OPTIMIZE_PATH}/处理主题包切换主题多余刷新` },
        { text: '项目打包资源底层替换', link: `${EXPLORE_OPTIMIZE_PATH}/项目打包资源底层替换` },
        { text: '工厂模式缓存函数调用', link: `${EXPLORE_OPTIMIZE_PATH}/工厂模式缓存函数调用` },
        { text: '首页图片资源懒加载优化', link: `${EXPLORE_OPTIMIZE_PATH}/首页图片资源懒加载优化` },
      ]
    },
    {
      text: '相关分享',
      collapsed: false,
      items: [
        { text: '大门朝哪开？', link: `${EXPLORE_SHARE_PATH}/大门朝哪开` },
        { text: '一起喝水吧：杯垫开发记录', link: `${EXPLORE_SHARE_PATH}/喝吧喝吧-杯垫开发记录` },
        { text: '6.28 杭州AI嘉年华简短感受', link: `${EXPLORE_SHARE_PATH}/6.28 杭州AI嘉年华简短感受` },
        { text: 'Transform模型初步探索', link: `${EXPLORE_SHARE_PATH}/Transform模型初步探索` },
        { text: '大模型体验记录', link: `${EXPLORE_SHARE_PATH}/大模型体验记录` },
        { text: 'Coding配置与使用入门', link: `${EXPLORE_SHARE_PATH}/Coding配置与使用入门` },
        { text: '初试软硬件产品开发体验', link: `${EXPLORE_SHARE_PATH}/初试软硬件产品开发体验` },
        { text: 'Apple GPT 土耳其订阅', link: `${EXPLORE_SHARE_PATH}/gpt土耳其订阅` },
        { text: '睡个好觉 - Hackday项目记录', link: `${EXPLORE_SHARE_PATH}/睡个好觉 - Hackday项目记录` },
        { text: 'hackday参与后感想', link: `${EXPLORE_SHARE_PATH}/hackday参与后感想` },
        { text: '心意册小程序开发的感受', link: `${EXPLORE_SHARE_PATH}/一些微信小程序开发的感受` },
        { text: '0917 小红书推广总结', link: `${EXPLORE_SHARE_PATH}/0917-小红书推广总结` },
      ]
    },
    {
      text: '其他探索',
      collapsed: false,
      items: otherExploreItems,
    }
  ]
}

export const navExplore: VitePressNav = {
  text: 'Explore',
  items: [
    {
      text: '前端探索',
      link: '/pages/explore/frontend/eslint和prettier配置',
      activeMatch: '/pages/explore/'
    },
    {
      text: '性能优化',
      link: '/pages/explore/optimize/工厂模式缓存函数调用',
      activeMatch: '/pages/explore/'
    },
    {
      text: '相关分享',
      link: '/pages/explore/share/6.28 杭州AI嘉年华简短感受',
      activeMatch: '/pages/explore/'
    },
    {
      text: '其他探索',
      link: '/pages/explore/others/express中配置log4js',
      activeMatch: '/pages/explore/'
    },
  ]
}
