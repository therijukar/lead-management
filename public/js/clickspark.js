'use strict';

class ClickSpark {
  constructor(options = {}) {
    this.sparkColor = options.sparkColor || '#3b82f6'; // Premium vibrant blue
    this.sparkSize = options.sparkSize !== undefined ? options.sparkSize : 12;
    this.sparkRadius = options.sparkRadius !== undefined ? options.sparkRadius : 20;
    this.sparkCount = options.sparkCount !== undefined ? options.sparkCount : 8;
    this.duration = options.duration !== undefined ? options.duration : 500;
    this.easing = options.easing || 'ease-out';
    this.extraScale = options.extraScale !== undefined ? options.extraScale : 1.0;

    this.sparks = [];
    this.canvas = null;
    this.ctx = null;
    this.animationId = null;

    this.init();
  }

  init() {
    // Create overlay canvas covering the viewport
    this.canvas = document.createElement('canvas');
    this.canvas.style.position = 'fixed';
    this.canvas.style.top = '0';
    this.canvas.style.left = '0';
    this.canvas.style.width = '100vw';
    this.canvas.style.height = '100vh';
    this.canvas.style.pointerEvents = 'none';
    this.canvas.style.zIndex = '999999'; // Ensure it draws over other UI layers
    this.canvas.style.display = 'block';
    this.canvas.style.userSelect = 'none';

    document.body.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this.resizeCanvas();
    window.addEventListener('resize', () => this.resizeCanvas());
    document.addEventListener('click', (e) => this.handleClick(e));

    this.animate();
  }

  resizeCanvas() {
    if (this.canvas) {
      this.canvas.width = window.innerWidth;
      this.canvas.height = window.innerHeight;
    }
  }

  easeFunc(t) {
    switch (this.easing) {
      case 'linear':
        return t;
      case 'ease-in':
        return t * t;
      case 'ease-in-out':
        return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
      default:
        return t * (2 - t); // ease-out
    }
  }

  handleClick(e) {
    if (!this.canvas) return;
    const x = e.clientX;
    const y = e.clientY;
    const now = performance.now();

    const newSparks = Array.from({ length: this.sparkCount }, (_, i) => ({
      x,
      y,
      angle: (2 * Math.PI * i) / this.sparkCount,
      startTime: now
    }));

    this.sparks.push(...newSparks);
  }

  animate(timestamp) {
    if (!timestamp) {
      this.animationId = requestAnimationFrame((t) => this.animate(t));
      return;
    }

    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    this.sparks = this.sparks.filter(spark => {
      const elapsed = timestamp - spark.startTime;
      if (elapsed >= this.duration) {
        return false;
      }

      const progress = elapsed / this.duration;
      const eased = this.easeFunc(progress);

      const distance = eased * this.sparkRadius * this.extraScale;
      const lineLength = this.sparkSize * (1 - eased);

      const x1 = spark.x + distance * Math.cos(spark.angle);
      const y1 = spark.y + distance * Math.sin(spark.angle);
      const x2 = spark.x + (distance + lineLength) * Math.cos(spark.angle);
      const y2 = spark.y + (distance + lineLength) * Math.sin(spark.angle);

      this.ctx.strokeStyle = this.sparkColor;
      this.ctx.lineWidth = 2;
      this.ctx.lineCap = 'round';
      this.ctx.beginPath();
      this.ctx.moveTo(x1, y1);
      this.ctx.lineTo(x2, y2);
      this.ctx.stroke();

      return true;
    });

    this.animationId = requestAnimationFrame((t) => this.animate(t));
  }
}

// Initialize ClickSpark on page load
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => new ClickSpark());
} else {
  new ClickSpark();
}
