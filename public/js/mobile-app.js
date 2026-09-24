/**
 * LeadFlow Mobile App Native Bridge (Capacitor)
 */
(function () {
  'use strict';

  // Check if running inside Capacitor Native Container
  const isCapacitor = typeof window.Capacitor !== 'undefined' && window.Capacitor.isNativePlatform();

  if (!isCapacitor) {
    return;
  }

  document.addEventListener('DOMContentLoaded', async () => {
    try {
      const { StatusBar, Style } = window.Capacitor.Plugins.StatusBar || {};
      const { App } = window.Capacitor.Plugins.App || {};
      const { SplashScreen } = window.Capacitor.Plugins.SplashScreen || {};
      const { Haptics, ImpactStyle } = window.Capacitor.Plugins.Haptics || {};

      // 1. Configure Dark Status Bar
      if (StatusBar) {
        try {
          await StatusBar.setStyle({ style: 'DARK' });
          await StatusBar.setBackgroundColor({ color: '#080b14' });
        } catch (e) {
          console.warn('[Mobile] StatusBar config error:', e);
        }
      }

      // 2. Hide Splash Screen after initial load
      if (SplashScreen) {
        setTimeout(async () => {
          try {
            await SplashScreen.hide();
          } catch (e) {}
        }, 800);
      }

      // 3. Android Hardware Back Button Handling
      if (App) {
        App.addListener('backButton', ({ canGoBack }) => {
          // Check if any modal is open
          const openModal = document.querySelector('.modal[style*="display: flex"], .modal.active, .modal.show, #leadModal[style*="display: block"], #leadModal[style*="display: flex"], #leadModal:not([style*="none"])');
          if (openModal && typeof window.closeModal === 'function') {
            window.closeModal();
            return;
          }

          // Check if filter popover is open
          const popover = document.getElementById('advancedFilterPopover');
          if (popover && popover.style.display === 'block') {
            popover.style.display = 'none';
            return;
          }

          // Check if mobile sidebar is open
          const sidebar = document.getElementById('sidebar');
          const overlay = document.getElementById('sidebarOverlay');
          if (sidebar && sidebar.classList.contains('mobile-open')) {
            sidebar.classList.remove('mobile-open');
            if (overlay) overlay.classList.remove('active');
            return;
          }

          if (canGoBack && window.location.pathname !== '/index.html' && window.location.pathname !== '/') {
            window.history.back();
          } else {
            App.exitApp();
          }
        });
      }

      // 4. Subtle Haptic Feedback on button clicks
      if (Haptics) {
        document.addEventListener('click', (e) => {
          const target = e.target.closest('button, .btn, .filter-tab, .btn-action');
          if (target) {
            try {
              Haptics.impact({ style: ImpactStyle ? ImpactStyle.Light : 'LIGHT' });
            } catch (err) {}
          }
        }, { passive: true });
      }

      console.log('🚀 [LeadFlow] Mobile Native Bridge initialized successfully.');
    } catch (err) {
      console.warn('[Mobile] Initialization warning:', err);
    }
  });
})();
