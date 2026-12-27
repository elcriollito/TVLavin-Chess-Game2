/**
 * CAISSA Auth Module
 *
 * Handles Clerk initialization, session management, and profile bootstrapping.
 * Exposes window.CAISSA_AUTH for global auth state access.
 */

(function() {
    'use strict';

    const CLERK_UI_VERSION = '1.30.1';
    const CLERK_JS_VERSION = '6.28.1';
    const CLERK_UI_CDN_URL = `https://cdn.jsdelivr.net/npm/@clerk/ui@${CLERK_UI_VERSION}/dist/ui.browser.js`;
    const CLERK_JS_CDN_URL = `https://cdn.jsdelivr.net/npm/@clerk/clerk-js@${CLERK_JS_VERSION}/dist/clerk.browser.js`;
    const CLERK_UI_INTEGRITY = 'sha384-BX9kdfAv6/55jYgfyaZcddR1/MJYO/idlamutUDyTEv0YUL56a9Wx7IHgfEnbL82';
    const CLERK_JS_INTEGRITY = 'sha384-hDYzybzZL06dXvUhFHr0WXKf/sBfpbnhOwxF4xa/m4/hOYAAgZrNpO1n6eJ5np47';

    // Global auth state object
    window.CAISSA_AUTH = {
        isSignedIn: false,
        isLoaded: false,
        userId: null,
        email: null,
        fullName: null,
        imageUrl: null,
        clerk: null,
        status: 'loading'
    };

    // Private state
    let _clerkInstance = null;
    let _sessionListeners = [];
    let _clerkLoadPromise = null;
    let _initializePromise = null;
    let _sessionListenerAttached = false;
    let _automaticRetryUsed = false;
    let _lastAuthSignature = '';
    let _lastBootstrappedUserId = null;

    function _getConfiguredPublishableKey() {
        const key = String(window.CAISSA_AUTH_CONFIG?.CLERK_PUBLISHABLE_KEY || '').trim();
        if (!window.CAISSA_AUTH_CONFIG_UTILS?.isValidClerkPublishableKey?.(key)) return '';
        return key;
    }

    function _getClerkDomain(publishableKey) {
        try {
            const encodedDomain = publishableKey.split('_')[2];
            const domain = window.atob(encodedDomain).slice(0, -1);
            if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) throw new Error('Invalid domain');
            return domain;
        } catch (_) {
            throw new Error('Invalid Clerk publishable key domain');
        }
    }

    function _loadScript(src, { integrity, publishableKey } = {}) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.async = true;
            script.crossOrigin = 'anonymous';
            script.referrerPolicy = 'no-referrer';
            script.src = src;
            if (integrity) script.integrity = integrity;
            if (publishableKey) script.dataset.clerkPublishableKey = publishableKey;
            script.onload = () => resolve(script);
            script.onerror = () => {
                script.remove?.();
                reject(new Error('Clerk asset failed to load'));
            };
            document.head.appendChild(script);
        });
    }

    async function _loadScriptWithFallback(sources, options, validate, label) {
        let lastError;
        for (const source of sources) {
            let script;
            try {
                if (validate()) return;
                const src = typeof source === 'function' ? source() : source;
                script = await _loadScript(src, options);
                if (!validate()) throw new Error(`${label} did not expose the expected browser API`);
                return;
            } catch (error) {
                script?.remove?.();
                lastError = error;
                console.warn(`CAISSA Auth: ${label} source unavailable; trying the next approved source`);
            }
        }
        throw lastError || new Error(`No approved ${label} source is available`);
    }

    async function _loadClerkSdk(publishableKey, includeUi) {
        const sdkReady = () => Boolean(window.Clerk && typeof window.Clerk.load === 'function');
        const uiReady = () => typeof window.__internal_ClerkUICtor === 'function';
        if (sdkReady() && (!includeUi || uiReady())) return window.Clerk;
        if (_clerkLoadPromise) return _clerkLoadPromise;

        const attempt = (async () => {
            if (includeUi && !uiReady()) {
                await _loadScriptWithFallback([
                    CLERK_UI_CDN_URL,
                    () => `https://${_getClerkDomain(publishableKey)}/npm/@clerk/ui@${CLERK_UI_VERSION}/dist/ui.browser.js`
                ], { integrity: CLERK_UI_INTEGRITY }, uiReady, 'Clerk UI');
            }
            if (!sdkReady()) {
                await _loadScriptWithFallback([
                    CLERK_JS_CDN_URL,
                    () => `https://${_getClerkDomain(publishableKey)}/npm/@clerk/clerk-js@${CLERK_JS_VERSION}/dist/clerk.browser.js`
                ], { integrity: CLERK_JS_INTEGRITY, publishableKey }, sdkReady, 'ClerkJS');
            }
            return window.Clerk;
        })();

        _clerkLoadPromise = attempt;
        attempt.catch(() => {
            if (_clerkLoadPromise === attempt) _clerkLoadPromise = null;
        });
        return attempt;
    }

    /**
     * Initialize Clerk and set up session watching
     */
    async function _initializeAuthOnce() {
        const config = window.CAISSA_AUTH_CONFIG;
        if (window.CAISSA_AUTH_CONFIG_READY) {
            try {
                await window.CAISSA_AUTH_CONFIG_READY;
            } catch (error) {
                console.warn('[Auth] Public auth config could not be loaded', error.message);
            }
        }
        const publishableKey = _getConfiguredPublishableKey();

        // Check for valid config
        if (!config || !publishableKey) {
            console.warn('[Auth] Clerk disabled: missing publishableKey');
            window.CAISSA_AUTH.isLoaded = true;
            window.CAISSA_AUTH.status = 'unavailable';
            _notifyListeners();
            return false;
        }

        try {
            const includeUi = document.documentElement?.hasAttribute('data-caissa-clerk-ui') === true;
            await _loadClerkSdk(publishableKey, includeUi);

            // Initialize Clerk
            _clerkInstance = window.Clerk;
            const authDefaultDestination = window.CAISSA_REDIRECTS?.sanitizeInternalRedirect?.(
                config.AUTH_DEFAULT_DESTINATION,
                '/'
            ) || '/';
            await _clerkInstance.load({
                publishableKey,
                signInUrl: '/signin',
                signUpUrl: '/signup',
                signInFallbackRedirectUrl: authDefaultDestination,
                signUpFallbackRedirectUrl: authDefaultDestination,
                ...(config.CLERK_PROXY_URL ? { proxyUrl: config.CLERK_PROXY_URL } : {}),
                ...(includeUi ? { ui: { ClerkUI: window.__internal_ClerkUICtor } } : {})
            });

            window.CAISSA_AUTH.clerk = _clerkInstance;

            // Set up session listener
            if (!_sessionListenerAttached) {
                _clerkInstance.addListener(() => {
                    _handleSessionChange();
                });
                _sessionListenerAttached = true;
            }

            // Initial session check. Mark loaded first so UI never renders a
            // transient signed-out state while Clerk already has a session.
            window.CAISSA_AUTH.isLoaded = true;
            _handleSessionChange();

            console.log('CAISSA Auth: Initialized successfully');
            return true;

        } catch (error) {
            console.warn('CAISSA Auth: Initialization failed - running without authentication', error);
            window.CAISSA_AUTH.isLoaded = true;
            window.CAISSA_AUTH.status = 'unavailable';
        }

        _notifyListeners();
        return false;
    }

    function initializeAuth() {
        if (_initializePromise) return _initializePromise;
        const attempt = _initializeAuthOnce().then(initialized => {
            if (!initialized && _initializePromise === attempt) {
                _initializePromise = null;
                if (!_automaticRetryUsed && _getConfiguredPublishableKey() && typeof window.setTimeout === 'function') {
                    _automaticRetryUsed = true;
                    window.setTimeout(() => {
                        if (!_initializePromise && window.CAISSA_AUTH.status === 'unavailable') initializeAuth();
                    }, 1_000);
                }
            }
            return window.CAISSA_AUTH;
        });
        _initializePromise = attempt;
        return attempt;
    }

    /**
     * Handle session state changes
     */
    function _handleSessionChange() {
        const clerk = _clerkInstance;
        if (!clerk) return;

        const user = clerk.user;
        const session = clerk.session;

        if (user && session) {
            // User is signed in
            window.CAISSA_AUTH.isSignedIn = true;
            window.CAISSA_AUTH.userId = user.id;
            window.CAISSA_AUTH.email = user.primaryEmailAddress?.emailAddress || null;
            window.CAISSA_AUTH.fullName = user.fullName || user.firstName || 'User';
            window.CAISSA_AUTH.imageUrl = user.imageUrl || null;
            window.CAISSA_AUTH.status = 'authenticated';

            // Bootstrap local profile
            _bootstrapUserProfile(user);
        } else {
            // User is signed out
            window.CAISSA_AUTH.isSignedIn = false;
            window.CAISSA_AUTH.userId = null;
            window.CAISSA_AUTH.email = null;
            window.CAISSA_AUTH.fullName = null;
            window.CAISSA_AUTH.imageUrl = null;
            window.CAISSA_AUTH.status = 'anonymous';

            // Clear active session state but keep profile
            _clearSessionState();
        }

        _notifyListeners();
    }

    /**
     * Bootstrap user profile in localStorage
     * Creates profile if doesn't exist, preserves existing data
     */
    function _bootstrapUserProfile(user) {
        if (_lastBootstrappedUserId === user.id) return getUserProfile();
        _lastBootstrappedUserId = user.id;
        const config = window.CAISSA_AUTH_CONFIG;
        const storageKey = config.STORAGE_KEYS.USER_PROFILE;

        try {
            let profile = null;
            const stored = localStorage.getItem(storageKey);

            if (stored) {
                const allProfiles = JSON.parse(stored);
                // Check if profile exists for this user
                if (allProfiles[user.id]) {
                    profile = allProfiles[user.id];
                    // Update last login
                    profile.lastLoginAt = Date.now();
                    profile.email = user.primaryEmailAddress?.emailAddress || profile.email;
                    profile.fullName = user.fullName || user.firstName || profile.fullName;
                    profile.imageUrl = user.imageUrl || profile.imageUrl;
                    allProfiles[user.id] = profile;
                    localStorage.setItem(storageKey, JSON.stringify(allProfiles));
                } else {
                    // Create new profile for this user
                    profile = _createNewProfile(user);
                    allProfiles[user.id] = profile;
                    localStorage.setItem(storageKey, JSON.stringify(allProfiles));
                }
            } else {
                // First user ever - create storage structure
                profile = _createNewProfile(user);
                const allProfiles = { [user.id]: profile };
                localStorage.setItem(storageKey, JSON.stringify(allProfiles));
            }

            // Store current active user ID
            localStorage.setItem(config.STORAGE_KEYS.AUTH_STATE, JSON.stringify({
                activeUserId: user.id,
                signedInAt: Date.now()
            }));

            console.log('CAISSA Auth: Profile bootstrapped for user', user.id);
            return profile;

        } catch (error) {
            console.error('CAISSA Auth: Failed to bootstrap profile', error);
            return null;
        }
    }

    /**
     * Create a new user profile
     */
    function _createNewProfile(user) {
        const config = window.CAISSA_AUTH_CONFIG;
        return {
            userId: user.id,
            email: user.primaryEmailAddress?.emailAddress || null,
            fullName: user.fullName || user.firstName || 'User',
            imageUrl: user.imageUrl || null,
            role: 'member',
            isPremium: false,
            credits: config.DEFAULT_FREE_CREDITS,
            createdAt: Date.now(),
            lastLoginAt: Date.now()
        };
    }

    /**
     * Clear session state on sign out (keeps profile data)
     */
    function _clearSessionState() {
        const config = window.CAISSA_AUTH_CONFIG;
        try {
            localStorage.setItem(config.STORAGE_KEYS.AUTH_STATE, JSON.stringify({
                activeUserId: null,
                signedOutAt: Date.now()
            }));
        } catch (error) {
            console.error('CAISSA Auth: Failed to clear session state', error);
        }
    }

    /**
     * Get current user's profile from localStorage
     */
    function getUserProfile() {
        const config = window.CAISSA_AUTH_CONFIG;
        const userId = window.CAISSA_AUTH.userId;

        if (!userId) return null;

        try {
            const stored = localStorage.getItem(config.STORAGE_KEYS.USER_PROFILE);
            if (stored) {
                const allProfiles = JSON.parse(stored);
                return allProfiles[userId] || null;
            }
        } catch (error) {
            console.error('CAISSA Auth: Failed to get profile', error);
        }
        return null;
    }

    /**
     * Update user profile in localStorage
     */
    function updateUserProfile(updates) {
        const config = window.CAISSA_AUTH_CONFIG;
        const userId = window.CAISSA_AUTH.userId;

        if (!userId) {
            console.error('CAISSA Auth: Cannot update profile - no user signed in');
            return null;
        }

        try {
            const stored = localStorage.getItem(config.STORAGE_KEYS.USER_PROFILE);
            if (stored) {
                const allProfiles = JSON.parse(stored);
                if (allProfiles[userId]) {
                    allProfiles[userId] = { ...allProfiles[userId], ...updates };
                    localStorage.setItem(config.STORAGE_KEYS.USER_PROFILE, JSON.stringify(allProfiles));
                    return allProfiles[userId];
                }
            }
        } catch (error) {
            console.error('CAISSA Auth: Failed to update profile', error);
        }
        return null;
    }

    /**
     * Deduct credits from user profile
     * Returns true if successful, false if insufficient credits
     */
    function deductCredits(amount = 1) {
        const profile = getUserProfile();
        if (!profile) return false;

        if (profile.credits < amount) {
            return false;
        }

        updateUserProfile({ credits: profile.credits - amount });
        return true;
    }

    /**
     * Add credits to user profile
     */
    function addCredits(amount) {
        const profile = getUserProfile();
        if (!profile) return false;

        updateUserProfile({ credits: (profile.credits || 0) + amount });
        return true;
    }

    /**
     * Sign out the current user
     */
    async function signOut() {
        window.dispatchEvent(new CustomEvent('caissa-byo-clear'));
        if (_clerkInstance) {
            try {
                await _clerkInstance.signOut();
            } catch (error) {
                console.error('CAISSA Auth: Sign out failed', error);
            }
        }
    }

    /**
     * Redirect to sign in page
     */
    function redirectToSignIn(returnUrl = null) {
        const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const url = window.CAISSA_REDIRECTS.sanitizeInternalRedirect(returnUrl || currentPath, '/');
        window.location.href = '/signin?redirect_url=' + encodeURIComponent(url);
    }

    /**
     * Redirect to sign up page
     */
    function redirectToSignUp(returnUrl = null) {
        const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const url = window.CAISSA_REDIRECTS.sanitizeInternalRedirect(returnUrl || currentPath, '/');
        window.location.href = '/signup?redirect_url=' + encodeURIComponent(url);
    }

    /**
     * Add listener for auth state changes
     */
    function onAuthStateChange(callback) {
        if (typeof callback === 'function') {
            _sessionListeners.push(callback);
            // If already loaded, call immediately
            if (window.CAISSA_AUTH.isLoaded) {
                callback(window.CAISSA_AUTH);
            }
            return () => {
                _sessionListeners = _sessionListeners.filter(listener => listener !== callback);
            };
        }
        return () => {};
    }

    function whenReady() {
        if (window.CAISSA_AUTH.isLoaded) return Promise.resolve(window.CAISSA_AUTH);
        return new Promise(resolve => {
            const unsubscribe = onAuthStateChange(auth => {
                if (!auth.isLoaded) return;
                unsubscribe();
                resolve(auth);
            });
        });
    }

    /**
     * Notify all listeners of state change
     */
    function _notifyListeners() {
        const signature = JSON.stringify({
            sessionId: _clerkInstance?.session?.id || null,
            isLoaded: window.CAISSA_AUTH.isLoaded,
            isSignedIn: window.CAISSA_AUTH.isSignedIn,
            userId: window.CAISSA_AUTH.userId,
            email: window.CAISSA_AUTH.email,
            fullName: window.CAISSA_AUTH.fullName,
            imageUrl: window.CAISSA_AUTH.imageUrl,
            status: window.CAISSA_AUTH.status
        });

        if (signature === _lastAuthSignature) return;
        _lastAuthSignature = signature;

        _sessionListeners.forEach(callback => {
            try {
                callback(window.CAISSA_AUTH);
            } catch (error) {
                console.error('CAISSA Auth: Listener error', error);
            }
        });

        // Dispatch custom event for UI components
        window.dispatchEvent(new CustomEvent('caissa-auth-change', {
            detail: { ...window.CAISSA_AUTH }
        }));
    }

    /**
     * Get a short-lived Clerk session token (JWT) for API calls.
     * Returns null if not signed in.
     */
    async function getToken() {
        if (!_clerkInstance || !_clerkInstance.session) return null;
        try {
            return await _clerkInstance.session.getToken();
        } catch (e) {
            console.error('CAISSA Auth: Failed to get token', e);
            return null;
        }
    }

    // Expose public API
    window.CAISSA_AUTH.getToken = getToken;
    window.CAISSA_AUTH.init = initializeAuth;
    window.CAISSA_AUTH.getUserProfile = getUserProfile;
    window.CAISSA_AUTH.updateUserProfile = updateUserProfile;
    window.CAISSA_AUTH.deductCredits = deductCredits;
    window.CAISSA_AUTH.addCredits = addCredits;
    window.CAISSA_AUTH.signOut = signOut;
    window.CAISSA_AUTH.redirectToSignIn = redirectToSignIn;
    window.CAISSA_AUTH.redirectToSignUp = redirectToSignUp;
    window.CAISSA_AUTH.onAuthStateChange = onAuthStateChange;
    window.CAISSA_AUTH.whenReady = whenReady;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeAuth);
    } else {
        initializeAuth();
    }

})();
