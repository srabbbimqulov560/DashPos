import cfg from './config.js';

document.addEventListener('DOMContentLoaded', function () {
  initNavbar();
  initMobileMenu();
  initScrollAnimations();
  initPricing();
  initFAQ();
  initModal();
  initPhoneMask();
  initThemeToggle();
  setCopyrightYear();
});

// ---- Navbar Scroll Effect ----
function initNavbar() {
  const navbar = document.getElementById('navbar');
  window.addEventListener('scroll', function () {
    if (window.scrollY > 20) {
      navbar.classList.add('scrolled');
    } else {
      navbar.classList.remove('scrolled');
    }
  });
}

// ---- Mobile Menu ----
function initMobileMenu() {
  const toggleBtn = document.getElementById('mobile-toggle');
  const menu = document.getElementById('mobile-menu');
  const iconMenu = document.getElementById('icon-menu');
  const iconX = document.getElementById('icon-x');
  let isOpen = false;

  function toggleMenu(state) {
    isOpen = state;
    if (isOpen) {
      menu.classList.add('open');
      iconMenu.classList.add('hidden');
      iconX.classList.remove('hidden');
    } else {
      menu.classList.remove('open');
      iconMenu.classList.remove('hidden');
      iconX.classList.add('hidden');
    }
  }

  toggleBtn.addEventListener('click', () => toggleMenu(!isOpen));

  menu.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => toggleMenu(false));
  });

  document.getElementById('mobile-start-btn').addEventListener('click', () => {
    toggleMenu(false);
    openModal();
  });
}

// ---- Scroll Animations ----
function initScrollAnimations() {
  const animatedEls = document.querySelectorAll('.fade-up, .fade-left, .fade-right, .scale-in');
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
      }
    });
  }, { threshold: 0.1, rootMargin: '0px 0px -80px 0px' });

  animatedEls.forEach(el => observer.observe(el));

  // Hero animatsiyasi srazu boshlanishi uchun
  document.querySelectorAll('.hero-animate').forEach(el => {
    setTimeout(() => el.classList.add('visible'), 50);
  });
}

// ---- Pricing Toggle ----
function initPricing() {
  let isYearly = false;
  const prices = { Start: 299000, Advanced: 499000, Pro: 999000 };
  const btnMonthly = document.getElementById('toggle-monthly');
  const btnYearly = document.getElementById('toggle-yearly');

  function formatPrice(num) {
    return num.toLocaleString('ru-RU').replace(/\s/g, ' ');
  }

  function updatePrices() {
    Object.keys(prices).forEach(plan => {
      const base = prices[plan];
      const price = isYearly ? Math.round(base * 0.8) : base;
      const el = document.getElementById('price-' + plan);
      if (el) el.textContent = formatPrice(price);

      const noteEl = document.getElementById('note-' + plan);
      if (noteEl) {
        if (isYearly) {
          noteEl.classList.remove('hidden');
        } else {
          noteEl.classList.add('hidden');
        }
      }
    });
  }

  btnMonthly.addEventListener('click', () => {
    isYearly = false;
    btnMonthly.classList.add('active');
    btnMonthly.classList.remove('inactive');
    btnYearly.classList.remove('active');
    btnYearly.classList.add('inactive');
    updatePrices();
  });

  btnYearly.addEventListener('click', () => {
    isYearly = true;
    btnYearly.classList.add('active');
    btnYearly.classList.remove('inactive');
    btnMonthly.classList.remove('active');
    btnMonthly.classList.add('inactive');
    updatePrices();
  });
}

// ---- FAQ Accordion ----
function initFAQ() {
  const items = document.querySelectorAll('.faq-item');
  items.forEach(item => {
    const btn = item.querySelector('.faq-btn');
    const answer = item.querySelector('.faq-answer');
    const plusIcon = item.querySelector('.icon-plus');
    const minusIcon = item.querySelector('.icon-minus');

    btn.addEventListener('click', () => {
      const isOpen = answer.classList.contains('open');

      // Hammasini yopish
      items.forEach(other => {
        other.querySelector('.faq-answer').classList.remove('open');
        other.querySelector('.icon-plus').classList.remove('hidden');
        other.querySelector('.icon-minus').classList.add('hidden');
      });

      // Agar bosilgan element yopiq bo'lsa, ochish
      if (!isOpen) {
        answer.classList.add('open');
        plusIcon.classList.add('hidden');
        minusIcon.classList.remove('hidden');
      }
    });
  });
}

// ---- Telefon Maskasi (Barcha telefon maydonlari uchun) ----
function initPhoneMask() {
  const phoneInputs = document.querySelectorAll('.phone-input');
  phoneInputs.forEach(input => {
    input.addEventListener('input', function (e) {
      let val = e.target.value.replace(/\D/g, '');
      let match = val.match(/(\d{0,2})(\d{0,3})(\d{0,2})(\d{0,2})/);
      if (!match) return;
      e.target.value = !match[2] ? match[1] : `${match[1]} ${match[2]}${match[3] ? ` ${match[3]}` : ''}${match[4] ? ` ${match[4]}` : ''}`;
    });
  });
}

// ---- Contact Modal ----
function openModal() {
  document.getElementById('modal-backdrop').classList.remove('hidden');
  document.getElementById('modal-container').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  showForm();
  fetch(cfg.apiUrl + '/health').catch(() => {}); // Render uxlab qolgan bo'lsa, forma to'ldirilguncha uyg'onadi
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
  document.getElementById('modal-container').classList.add('hidden');
  document.body.style.overflow = '';
  setTimeout(resetForm, 300);
}

function showForm() {
  document.getElementById('modal-form-wrap').classList.remove('hidden');
  document.getElementById('modal-success-wrap').classList.add('hidden');
}

function resetForm() {
  showForm();
  document.getElementById('contact-form').reset();
  document.getElementById('form-error').textContent = '';
}

// ---- Contact Modal ----
// ---- Contact Modal ----
function initModal() {
  document.getElementById('modal-backdrop').addEventListener('click', closeModal);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-close-success').addEventListener('click', closeModal);

  document.querySelectorAll('.open-modal').forEach(btn => {
    btn.addEventListener('click', openModal);
  });

  document.getElementById('contact-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    const name = document.getElementById('field-name').value.trim();
    const phone = document.getElementById('field-phone').value.trim();
    const storeName = document.getElementById('field-storeName').value.trim();
    const storeType = document.getElementById('field-storeType').value;
    const errorEl = document.getElementById('form-error');
    const submitBtn = document.getElementById('submit-btn');

    if (!name || phone.length < 12 || !storeName || !storeType) {
      errorEl.textContent = 'Iltimos, barcha ma\'lumotlarni to\'g\'ri kiriting.';
      return;
    }

    errorEl.textContent = '';
    submitBtn.disabled = true;
    submitBtn.textContent = 'Yuborilmoqda...';

    try {
      const response = await fetch(cfg.apiUrl + '/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone: '+998' + phone.replace(/\D/g, ''), store_name: storeName, store_type: storeType, website: document.getElementById('field-website').value })
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);

      document.getElementById('modal-form-wrap').classList.add('hidden');
      document.getElementById('modal-success-wrap').classList.remove('hidden');

    } catch (err) {
      console.error("Dastur xatosi:", err);
      errorEl.textContent = 'Yuborilmadi. Internetni tekshirib, qaytadan bosing.';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'So\'rov yuborish';
    }
  });
}

// ---- Footer Year ----
function setCopyrightYear() {
  const yearEl = document.getElementById('footer-year');
  if(yearEl) {
    yearEl.textContent = '© ' + new Date().getFullYear() + ' Dash POS. Barcha huquqlar himoyalangan.';
  }
}

function initThemeToggle() {
  const toggleBtn = document.getElementById('theme-toggle');
  const body = document.body;
  const sunIcon = toggleBtn.querySelector('.theme-icon-sun');
  const moonIcon = toggleBtn.querySelector('.theme-icon-moon');

  // Saqlangan tanlovni tekshirish
  const currentTheme = localStorage.getItem('theme');
  if (currentTheme === 'dark') {
    body.classList.add('dark-mode');
    sunIcon.classList.add('hidden');
    moonIcon.classList.remove('hidden');
  }

  // Tugmani bosganda rejimni almashtirish
  toggleBtn.addEventListener('click', function() {
    body.classList.toggle('dark-mode');
    const isDarkMode = body.classList.contains('dark-mode');

    // Ikonkalarni almashtirish
    if (isDarkMode) {
      sunIcon.classList.add('hidden');
      moonIcon.classList.remove('hidden');
      localStorage.setItem('theme', 'dark'); // Tanlovni saqlash
    } else {
      sunIcon.classList.remove('hidden');
      moonIcon.classList.add('hidden');
      localStorage.setItem('theme', 'light');
    }
});
}