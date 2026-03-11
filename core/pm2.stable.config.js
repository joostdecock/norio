module.exports = {
  apps: [
    {
      name: 'core',
      script: './dist/index.mjs',
      cwd: '/morio/core',
      max_memory_restart: '500M',
      watch: false,
    },
  ],
}
