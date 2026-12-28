const { registerMobileTasks } = require('cypress-mobile');

module.exports = {
  e2e: {
    specPattern: 'cypress/e2e/mobile/**/*.cy.{js,ts}',
    supportFile: 'cypress/support/mobile.js',
    setupNodeEvents(on, config) {
      return registerMobileTasks(on, config, {
        app: {
          // The demo APK is built into the Android image.
          path: '/opt/cypress-mobile/demo.apk',
          package: 'com.example.cypressmobile',
          activity: '.MainActivity'
        },
        timeout: 15000,
        screenshotOnFailure: true
      });
    }
  },
  video: false,
  screenshotOnRunFailure: false,
  experimentalInteractiveRunEvents: true
};
