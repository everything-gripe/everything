export default defineNuxtConfig({
  nitro: {
    preset: 'vercel',
  },
  modules: [
    'vuetify-nuxt-module'
  ],
  vuetify: {
    moduleOptions: {},
    vuetifyOptions: {}
  },
  routeRules: {
    '/**': {cors: true}
  },
  runtimeConfig: {
    public: {
      defaultServices: JSON.parse(process.env.DEFAULT_SERVICES || '[]'),
      baseServiceDomain: process.env.BASE_SERVICE_DOMAIN || ''
    }
  },
  compatibilityDate: '2024-11-01'
});
