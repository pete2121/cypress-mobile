describe('Native Android demo', () => {
  beforeEach(() => {
    cy.mobile.launchApp();
  });

  it('signs in with valid credentials', () => {
    cy.mobile.get('~email').should('be.visible').type('test@example.com');
    cy.mobile.get('~password').type('demo123');
    cy.mobile.hideKeyboard();
    cy.mobile.get('~login-button').should('be.enabled').tap();
    cy.mobile.get('~welcome-message').should('be.visible').should('have.text', 'Welcome!');
    cy.mobile.get('~error-message').should('not.exist');
    cy.mobile.screenshot('login-success');
  });

  it('rejects invalid credentials', () => {
    cy.mobile.get('~email').type('wrong@example.com');
    cy.mobile.get('~password').type('wrong');
    cy.mobile.hideKeyboard();
    cy.mobile.get('~login-button').tap();
    cy.mobile.get('~error-message').should('contain.text', 'Invalid credentials');
    cy.mobile.get('~welcome-message').should('not.exist');
    cy.mobile.screenshot('login-error');
  });
});
