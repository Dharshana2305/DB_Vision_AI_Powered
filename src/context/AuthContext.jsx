import React, { createContext, useContext, useState, useEffect } from 'react';
import { api, setAuthToken } from '../api.js';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('ai_db_reviewer_token');
    if (!token) {
      setLoading(false);
      return;
    }

    api.getMe()
      .then(res => {
        setUser(res.user);
      })
      .catch(() => {
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const login = async (email, pass) => {
    const res = await api.login(email, pass);
    setAuthToken(res.token);
    setUser(res.user);
  };

  const register = async (name, email, pass, registrationToken) => {
    const res = await api.register(name, email, pass, registrationToken);
    if (res.token && res.user) {
      setAuthToken(res.token);
      setUser(res.user);
    }
    return res;
  };

  const setAuthenticatedUser = (u, token) => {
    setAuthToken(token);
    setUser(u);
  };

  const guestLogin = async () => {
    const res = await api.guestLogin();
    setAuthToken(res.token);
    setUser(res.user);
  };

  const logout = () => {
    setAuthToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, guestLogin, setAuthenticatedUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};

export default AuthContext;
