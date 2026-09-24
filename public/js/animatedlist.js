'use strict';

class AnimatedList {
  constructor(listElement, options = {}) {
    if (!listElement) return;
    this.list = listElement;
    this.showGradients = options.showGradients !== undefined ? options.showGradients : true;
    this.enableArrowNavigation = options.enableArrowNavigation !== undefined ? options.enableArrowNavigation : true;
    
    this.selectedIndex = -1;
    this.topGradient = null;
    this.bottomGradient = null;
    this.intersectionObserver = null;

    this.init();
  }

  init() {
    // 1. Viewport animation: scale/fade in-view
    this.intersectionObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
        } else {
          entry.target.classList.remove('in-view');
        }
      });
    }, { 
      root: this.list,
      threshold: 0.1,
      rootMargin: '10px 0px 10px 0px'
    });

    // Observe initial children
    Array.from(this.list.children).forEach(child => {
      this.intersectionObserver.observe(child);
    });

    // Observe future dynamically synced cards
    const mutationObserver = new MutationObserver((mutations) => {
      mutations.forEach(mutation => {
        mutation.addedNodes.forEach(node => {
          if (node.nodeType === 1 && node.classList.contains('lead-card')) {
            this.intersectionObserver.observe(node);
          }
        });
      });
    });
    mutationObserver.observe(this.list, { childList: true });

    // 2. Set up Scroll Gradients
    if (this.showGradients) {
      const parent = this.list.parentElement;
      this.topGradient = parent.querySelector('.top-gradient');
      this.bottomGradient = parent.querySelector('.bottom-gradient');
      
      this.list.addEventListener('scroll', () => this.handleScroll());
      // Set initial state
      setTimeout(() => this.handleScroll(), 100);
    }

    // 3. Arrow Keyboard Navigation
    if (this.enableArrowNavigation) {
      window.addEventListener('keydown', (e) => this.handleKeyDown(e));
      
      // Mouse move selection tracking (mimicking hover state syncing)
      this.list.addEventListener('mousemove', (e) => {
        const card = e.target.closest('.lead-card');
        if (card) {
          const cards = Array.from(this.list.children).filter(el => el.classList.contains('lead-card'));
          const idx = cards.indexOf(card);
          if (idx !== -1 && idx !== this.selectedIndex) {
            this.setSelectedIndex(idx, false);
          }
        }
      });
    }
  }

  handleScroll() {
    const { scrollTop, scrollHeight, clientHeight } = this.list;
    if (this.topGradient) {
      this.topGradient.style.opacity = Math.min(scrollTop / 40, 1);
    }
    if (this.bottomGradient) {
      const bottomDistance = scrollHeight - (scrollTop + clientHeight);
      this.bottomGradient.style.opacity = scrollHeight <= clientHeight ? 0 : Math.min(bottomDistance / 40, 1);
    }
  }

  setSelectedIndex(index, smoothScroll = true) {
    const cards = Array.from(this.list.children).filter(el => el.classList.contains('lead-card'));
    
    // Clear previous highlight
    cards.forEach(card => card.classList.remove('keyboard-selected'));

    this.selectedIndex = index;
    if (this.selectedIndex < 0 || this.selectedIndex >= cards.length) return;

    const selectedCard = cards[this.selectedIndex];
    selectedCard.classList.add('keyboard-selected');

    if (smoothScroll) {
      const extraMargin = 40;
      const containerScrollTop = this.list.scrollTop;
      const containerHeight = this.list.clientHeight;
      const itemTop = selectedCard.offsetTop;
      const itemBottom = itemTop + selectedCard.offsetHeight;

      if (itemTop < containerScrollTop + extraMargin) {
        this.list.scrollTo({ top: itemTop - extraMargin, behavior: 'smooth' });
      } else if (itemBottom > containerScrollTop + containerHeight - extraMargin) {
        this.list.scrollTo({
          top: itemBottom - containerHeight + extraMargin,
          behavior: 'smooth'
        });
      }
    }
  }

  handleKeyDown(e) {
    const cards = Array.from(this.list.children).filter(el => el.classList.contains('lead-card'));
    if (cards.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = Math.min(this.selectedIndex + 1, cards.length - 1);
      this.setSelectedIndex(nextIdx, true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = Math.max(this.selectedIndex - 1, 0);
      this.setSelectedIndex(prevIdx, true);
    } else if (e.key === 'Enter') {
      if (this.selectedIndex >= 0 && this.selectedIndex < cards.length) {
        const card = cards[this.selectedIndex];
        // If Enter is pressed, trigger 'View Details' modal click
        const viewBtn = card.querySelector('.btn-view-lead');
        if (viewBtn) {
          e.preventDefault();
          viewBtn.click();
        }
      }
    }
  }
}

// Automatically bind to dashboard lead cards list if present
document.addEventListener('DOMContentLoaded', () => {
  const leadsList = document.getElementById('leadsList');
  if (leadsList) {
    window.animatedLeadsList = new AnimatedList(leadsList, {
      showGradients: true,
      enableArrowNavigation: true
    });
  }
});
